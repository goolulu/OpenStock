import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {connectToDatabase} from '@/database/mongoose';
import {isRateLimited} from '@/lib/rate-limit';
import {monitorMutationSchema} from '@/lib/investment-monitoring';
import {MonitoringError,createMonitoringService} from '@/lib/services/investment-monitoring';
import {codexSettings} from '@/lib/services/decision-codex';
export const runtime='nodejs';export const dynamic='force-dynamic';export const maxDuration=60;
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store','Vary':'Cookie'}});
const safe=(e:unknown)=>e instanceof MonitoringError?json({error:e.code},e.status):json({error:'storage_unavailable'},503);
function sameOrigin(r:NextRequest){const site=r.headers.get('sec-fetch-site');if(site==='cross-site'||site==='same-site')return false;const origin=r.headers.get('origin');if(!origin)return site==='same-origin'||site===null;try{const expected=new Set([r.nextUrl.origin]);if(process.env.BETTER_AUTH_URL)expected.add(new URL(process.env.BETTER_AUTH_URL).origin);const host=r.headers.get('host');if(host){expected.add('https://'+host);if(process.env.NODE_ENV!=='production')expected.add('http://'+host);}return expected.has(new URL(origin).origin);}catch{return false;}}
async function body(r:Request){const max=32*1024;if(Number(r.headers.get('content-length'))>max)throw new MonitoringError('body_too_large',413);if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw new MonitoringError('invalid_request');const rd=r.body.getReader(),parts:Uint8Array[]=[];let size=0;try{for(;;){const x=await rd.read();if(x.done)break;size+=x.value.length;if(size>max)throw new MonitoringError('body_too_large',413);parts.push(x.value);}}finally{await rd.cancel().catch(()=>{});rd.releaseLock();}try{return JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw new MonitoringError('invalid_request');}}

async function service(){const db=(await connectToDatabase()).connection.db;if(!db)throw new MonitoringError('storage_unavailable',503);return createMonitoringService(db);}
export async function GET(r:NextRequest){const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);
try{if(await isRateLimited('monitor-read:'+user.id,90,60))return json({error:'rate_limited'},429);const svc=await service(),id=r.nextUrl.searchParams.get('id');if(id&&!z.uuid().safeParse(id).success)return json({error:'invalid_request'},400);const c=codexSettings();return json({...await (id?svc.detail(user.id,id):svc.list(user.id)),enabled:c?.owner===user.id,aiEnabled:c?.owner===user.id&&c.activeResearch===true});}catch(e){return safe(e);}}
export async function POST(r:NextRequest){const user=(await readAuthoritativeSession(r.headers))?.user;if(!user)return json({error:'unauthorized'},401);if(!sameOrigin(r))return json({error:'forbidden'},403);
try{if(await isRateLimited('monitor-write:'+user.id,30,60))return json({error:'rate_limited'},429);const parsed=monitorMutationSchema.safeParse(await body(r));if(!parsed.success)return json({error:'invalid_request',message:parsed.error.issues[0]?.message},400);const x=parsed.data,svc=await service(),owner=user.id;
 if(x.action==='add')return json(await svc.add(owner,x.symbol,x.company,x.cadence),201);
 if(x.action==='configure')return json(await svc.configure(owner,x.id,x.revision,x.config));
 if(x.action==='baseline')return json(await svc.rebaseline(owner,x.id,x.revision));
 if(x.action==='global')return json(await svc.saveGlobal(owner,x.settings));
 if(x.action==='cancel')return json(await svc.cancel(owner,x.id,x.jobId));
 if(x.action==='handoff')return json(await svc.handoff(owner,x.id,x.eventId));
 if(x.action==='read-event'||x.action==='acknowledge')return json(await svc.mark(owner,x.id,x.eventId,x.action==='acknowledge'));
 if(x.action==='scan'){const c=codexSettings();if(c?.owner!==owner||x.deep&&!c.activeResearch)return json({error:'monitor_worker_unavailable'},409);return json(await svc.enqueue(owner,await svc.read(owner,x.id),x.deep,'manual'),202);}
 return json({error:'invalid_request'},400);
}catch(e){return safe(e);}}
