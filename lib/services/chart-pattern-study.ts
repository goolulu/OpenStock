import {createHash,randomUUID} from 'node:crypto';
import {BSON,type Db} from 'mongodb';
import {addDays,lastCompletedDay} from '@/lib/backtest';
import {SCORE_VERSION,studyRun,observations,scorePatterns,type StudyRun,type ScoreJob,type ScoreWindow} from '@/lib/chart-pattern-score';
import {summarizeStudies,type StudyFilter} from '@/lib/chart-pattern-statistics';
import {fetchHistory} from './backtest-market';
const LEASE=120_000,HOUR=3600_000;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
type Row=StudyRun&{_id:string;scoreVersion:string;attempts?:number};
const id=(owner:string,job:string)=>hash([owner,job,SCORE_VERSION]);
export function createPatternStudy(db:Db,market=fetchHistory,clock=()=>new Date()){
 const jobs=db.collection<ScoreJob>('chart_ai_jobs'),study=db.collection<Row>('chart_pattern_studies');let initialized:Promise<unknown>|undefined,nextRegister=0;
 const ready=()=>initialized??=Promise.all([study.createIndex({owner:1,jobId:1,scoreVersion:1},{unique:true}),study.createIndex({owner:1,nextCheckAt:1,leaseUntil:1}),study.createIndex({owner:1,cohort:1,symbol:1,'scans.timeframe':1})]).catch(e=>{initialized=undefined;throw e;});
 async function register(owner:string){await ready();const now=clock();if(now.getTime()<nextRegister)return false;nextRegister=now.getTime()+5000;
  const candidates=await jobs.aggregate<{id:string}>([{$match:{owner,mode:{$in:['historical','scheduled']},status:{$in:['succeeded','failed']},scanLedgers:{$exists:true}}},{$sort:{createdAt:1,id:1}},{$project:{id:1,owner:1}},{$lookup:{from:study.collectionName,let:{candidate:'$id',scope:'$owner'},pipeline:[{$match:{$expr:{$and:[{$eq:['$jobId','$$candidate']},{$eq:['$owner','$$scope']},{$eq:['$scoreVersion',SCORE_VERSION]}]}}},{$project:{_id:1}},{$limit:1}],as:'record'}},{$match:{record:{$size:0}}},{$limit:1},{$project:{id:1}}]).toArray();if(!candidates.length){nextRegister=now.getTime()+15_000;return false;}
  const j=await jobs.findOne({id:candidates[0].id,owner});if(!j)return false;
  const r=studyRun(j,now);if(!r){ // Durable non-scoreable record prevents starvation on corrupt legacy ledger.
   await study.updateOne({_id:id(owner,j.id)},{$setOnInsert:{_id:id(owner,j.id),owner,jobId:j.id,scoreVersion:SCORE_VERSION,symbol:j.symbol,cohort:j.mode==='historical'?'simulation':'archive',asOf:j.asOf??'',issuedAt:j.finishedAt??j.createdAt,entryStart:'',scans:[],candidateRefs:[],checkpoints:[],registeredAt:now.toISOString(),nextCheckAt:new Date('9999-01-01')}},{upsert:true});return true;
  }
  r.candidateRefs=observations(j,r).map(({frozen,...o})=>o);
  await study.updateOne({_id:id(owner,j.id)},{$setOnInsert:{_id:id(owner,j.id),...r,scoreVersion:SCORE_VERSION}},{upsert:true});return true;
 }
 async function evaluateOne(owner:string,signal?:AbortSignal){if(signal?.aborted)return false;await ready();const now=clock(),lease=randomUUID(),row=await study.findOneAndUpdate({owner,nextCheckAt:{$lte:now},$or:[{leaseUntil:{$exists:false}},{leaseUntil:{$lte:now}}]},{$set:{lease,leaseUntil:new Date(now.getTime()+LEASE)}},{sort:{nextCheckAt:1,_id:1},returnDocument:'after'});if(!row)return false;
  const where={_id:row._id,owner,lease},j=await jobs.findOne({owner,id:row.jobId});const through=lastCompletedDay(now);let retry=false;
  const cp:ScoreWindow[]=[];for(const c of row.checkpoints){if(c.status!=='pending'||c.due>through){cp.push(c);continue;}
   if(!j){cp.push({...c,status:'unscorable',reason:'frozen_job_missing'});continue;}
   if(!row.candidateRefs?.length||!row.scans.some(s=>s.eligible)){cp.push({...c,status:'unscorable',reason:'no_eligible_frozen_candidates'});continue;}
   if(signal?.aborted)return false;
   try{const from=addDays(row.asOf,-8);const [stock,spy,qqq]=await Promise.all([row.symbol,'SPY','QQQ'].map(symbol=>market(symbol,from,through,now,c.due)));const h={stock,spy,qqq};const outcomes=scorePatterns(j,row,c,h,now.toISOString());const record:ScoreWindow={...c,status:outcomes.some(o=>o.status!=='unscorable')?'scored':'unscorable',scoredAt:now.toISOString(),history:h,dataHash:hash(h),outcomes};if(Buffer.byteLength(JSON.stringify(record))>4*1024*1024)throw Error('score_checkpoint_too_large');cp.push(record);
   }catch{if((row.attempts??0)>=2)cp.push({...c,status:'unscorable',reason:'market_data_or_storage_unavailable_after_3_attempts'});else{retry=true;cp.push(c);}}
  }
  if(signal?.aborted)return false;const due=cp.filter(c=>c.status==='pending').map(c=>Date.parse(addDays(c.due,1)+'T12:00:00Z'));const next=retry?new Date(now.getTime()+HOUR):due.length?new Date(Math.max(now.getTime()+HOUR,Math.min(...due))):new Date('9999-01-01');
  if(BSON.calculateObjectSize({...row,checkpoints:cp})>14*1024*1024){for(let i=0;i<cp.length;i++){if(row.checkpoints[i].status==='pending'&&cp[i].status!=='pending'){cp[i]={window:cp[i].window,due:cp[i].due,status:'unscorable',reason:'score_record_too_large'};}}}await study.updateOne(where,{$set:{checkpoints:cp,nextCheckAt:next,attempts:retry?(row.attempts??0)+1:0},$unset:{lease:'',leaseUntil:''}});return true;
 }
 async function list(owner:string,f:StudyFilter){await ready();const filter={owner,scoreVersion:SCORE_VERSION,cohort:f.cohort,scans:{$elemMatch:{timeframe:f.timeframe,...(f.version?{version:f.version}:{}),...(f.regime?{regime:f.regime}:{})}},...(f.symbol?{symbol:f.symbol}:{}),...(f.jobId?{jobId:f.jobId}:{})};const total=await study.countDocuments(filter);
  // No silently truncated statistic; for large cohorts require a tighter filter.
  if(total>1500)return {tooLarge:true,totalRuns:total,scoreVersion:SCORE_VERSION,totals:null,groups:[],rows:[],versions:[],totalRows:0};
  const rows=await study.aggregate<Row>([{$match:filter},{$set:{checkpoints:{$filter:{input:'$checkpoints',as:'c',cond:{$eq:['$$c.window',f.window]}}}}},{$unset:['checkpoints.history','checkpoints.outcomes.events']}]).toArray();return {...summarizeStudies(rows,f),totalRuns:total,scoreVersion:SCORE_VERSION,tooLarge:false};
 }
 async function detail(owner:string,jobId:string,patternId?:string){await ready();const row=await study.findOne({owner,jobId,scoreVersion:SCORE_VERSION});if(!row)return null;const j=await jobs.findOne({owner,id:jobId},{projection:{scanLedgers:1,status:1,model:1,asOf:1,finishedAt:1,createdAt:1,symbol:1,id:1,owner:1,mode:1,snapshot:1,companionSnapshot:1}});if(!j)return null;const {owner:_,lease:__,leaseUntil:___,_id:____,...safe}=row;const obs=observations(j,row);return {jobId:safe.jobId,symbol:safe.symbol,cohort:safe.cohort,asOf:safe.asOf,issuedAt:safe.issuedAt,entryStart:safe.entryStart,scans:safe.scans,scoreVersion:safe.scoreVersion,context:patternId?Object.values(j.scanLedgers??{}).filter(s=>obs.some(o=>o.candidateKey===patternId&&o.scanRunId===s.scanRunId)).map(s=>({timeframe:s.timeframe,marketContext:s.marketContext,contextEvidence:s.contextEvidence})):undefined,checkpoints:safe.checkpoints.map(({history,outcomes,...c})=>({...c,...(patternId?{outcomes:outcomes?.filter(o=>o.candidateKey===patternId),marketEvidence:history?{stockBars:history.stock.bars,spyBars:history.spy.bars,qqqBars:history.qqq.bars,retrievedAt:history.stock.retrievedAt}:undefined}:{outcomeCount:outcomes?.length})})),...patternId?{observations:obs.filter(o=>o.candidateKey===patternId)}:{observations:obs.map(({frozen,...o})=>o)}};}
 return {ready,register,evaluateOne,list,detail,async runNext(owner:string,signal?:AbortSignal){if(signal?.aborted)return false;const a=await register(owner),b=await evaluateOne(owner,signal);return a||b;}};
}
