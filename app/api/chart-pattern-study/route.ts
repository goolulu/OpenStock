import {NextRequest,NextResponse} from 'next/server';
import {z} from 'zod';
import {readAuthoritativeSession} from '@/lib/better-auth/auth';
import {connectToDatabase} from '@/database/mongoose';
import {isRateLimited} from '@/lib/rate-limit';
import {symbolSchema} from '@/lib/backtest';
import {PATTERN_TYPES} from '@/lib/chart-pattern-v2';
import {createPatternStudy} from '@/lib/services/chart-pattern-study';
export const runtime='nodejs';export const dynamic='force-dynamic';
const json=(x:unknown,status=200)=>NextResponse.json(x,{status,headers:{'Cache-Control':'private, no-store',Vary:'Cookie'}});
const query=z.strictObject({cohort:z.enum(['prospective','simulation','archive']),timeframe:z.enum(['1d','1w']),window:z.enum(['5','20','60']).transform(v=>Number(v) as 5|20|60),symbol:symbolSchema.optional(),version:z.string().min(1).max(800).optional(),regime:z.enum(['low','normal','high','unknown']).optional(),type:z.enum(PATTERN_TYPES).optional(),jobId:z.uuid().optional()});
const detail=z.strictObject({detail:z.uuid(),patternId:z.string().regex(/^[a-f0-9]{40}$/).optional()});
export async function GET(r:NextRequest){const owner=(await readAuthoritativeSession(r.headers))?.user?.id;if(!owner)return json({error:'unauthorized'},401);
 try{if(await isRateLimited('pattern-study:'+owner,60,60))return json({error:'rate_limited'},429);const params=r.nextUrl.searchParams;if(new Set(params.keys()).size!==[...params.keys()].length)return json({error:'invalid_request'},400);const x=Object.fromEntries(params),p=params.has('detail')?detail.safeParse(x):query.safeParse(x);if(!p.success)return json({error:'invalid_request'},400);
 const db=(await connectToDatabase()).connection.db;if(!db)return json({error:'storage_unavailable'},503);
 const svc=createPatternStudy(db);if('detail' in p.data){const value=await svc.detail(owner,p.data.detail,p.data.patternId);return value&&(!p.data.patternId||value.observations?.length)?json(value):json({error:'not_found'},404);}
 return json(await svc.list(owner,p.data));}catch{return json({error:'storage_unavailable'},503);}}
