import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {isRateLimited} from '@/lib/rate-limit';
import {connectToDatabase} from '@/database/mongoose';
import {codexSettings} from '@/lib/services/decision-codex';
import {autoPlanInput} from '@/lib/chart-auto-plan';
import {AutoPlanError,createAutoPlanService} from '@/lib/services/chart-auto-plan';
export const runtime='nodejs';export const dynamic='force-dynamic';
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
function safe(e:unknown){return e instanceof AutoPlanError?json({error:e.code},e.status):json({error:'storage_unavailable'},503);}
async function service(){const db=(await connectToDatabase()).connection.db;if(!db)throw new AutoPlanError('storage_unavailable',503);return createAutoPlanService(db);}
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;
 const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;
 try{const allowed=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)allowed.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){allowed.add('https://'+host);if(process.env.NODE_ENV!=='production')allowed.add('http://'+host);}return allowed.has(new URL(origin).origin);}catch{return false;}}
async function body(r:Request){const max=32*1024;if(Number(r.headers.get('content-length'))>max)throw new AutoPlanError('body_too_large',413);if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new AutoPlanError('invalid_request');
 const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.length;if(size>max)throw new AutoPlanError('body_too_large',413);parts.push(next.value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new AutoPlanError('invalid_request');}}
export async function GET(r:NextRequest){const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
 if(codexSettings()?.owner!==owner)return json({enabled:false});
 try{if(await isRateLimited('chart-auto-plan-read:'+owner,90,60))return json({error:'rate_limited'},429);
 const before=r.nextUrl.searchParams.get('before');if(before!==null&&!z.uuid().safeParse(before).success)return json({error:'invalid_request'},400);
 return json(await (await service()).list(owner,before??undefined));}catch(e){return safe(e);}}
export async function POST(r:NextRequest){const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
 if(codexSettings()?.owner!==owner||!sameOrigin(r))return json({error:'forbidden'},403);
 try{if(await isRateLimited('chart-auto-plan-write:'+owner,20,60))return json({error:'rate_limited'},429);
 const parsed=autoPlanInput.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.message},400);
 return json({plan:await (await service()).configure(owner,parsed.data)});}catch(e){return safe(e);}}
